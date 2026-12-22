import { describe, expect, it } from 'vitest';
import { askPresenceState, type AskPresenceState } from './askPresence';

const ORDER = ['held', 'working', 'needs', 'draft', 'listening', 'refused'] as const;
const NAME: Record<(typeof ORDER)[number], AskPresenceState> = { held: 'held', working: 'thinking', needs: 'needs', draft: 'done', listening: 'listening', refused: 'refused' };

const NONE = { working: false, draft: false, listening: false, held: false, needs: false, refused: false };

describe('askPresenceState', () => {
  it('is idle with no fact set', () => {
    expect(askPresenceState({ ...NONE })).toBe('idle');
  });

  it('shows each fact alone as its own state', () => {
    for (const fact of ORDER) {
      expect(askPresenceState({ ...NONE, [fact]: true }), fact).toBe(NAME[fact]);
    }
  });

  it('ranks held > thinking > needs > done > listening > refused over every combination', () => {
    for (let bits = 0; bits < 64; bits += 1) {
      const facts = Object.fromEntries(ORDER.map((fact, bit) => [fact, (bits & (1 << bit)) !== 0])) as Record<(typeof ORDER)[number], boolean>;
      const first = ORDER.find(fact => facts[fact]);
      expect(askPresenceState(facts), JSON.stringify(facts)).toBe(first ? NAME[first] : 'idle');
    }
  });
});
