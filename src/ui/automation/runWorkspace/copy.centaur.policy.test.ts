import { describe, expect, it } from 'vitest';

import { CENTAUR_TURN_COPY } from './CentaurTurnCard';
import {
  AGENT_CENTAUR_CANCEL_COPY,
  AGENT_CENTAUR_CONTINUE_COPY,
  AGENT_CENTAUR_UNUSABLE_REQUEST_COPY,
} from './copy';

describe('centaur turn copy policy', () => {
  it('states the rollback trade and surviving History path before opening', () => {
    const warning = CENTAUR_TURN_COPY['centaur-turn-offered'].warning;
    expect(warning).toContain('ends this run’s ability to undo itself');
    expect(warning).toContain('Rollback and step rewind');
    expect(warning).toContain('History');
    expect(warning).toContain('one at a time');
  });

  it('does not claim Cancel means no edit occurred', () => {
    const open = CENTAUR_TURN_COPY['centaur-turn-open'];
    expect(open.secondaryAction).toBe('Cancel Manual Step');
    expect(open.cancelNote).toBe(
      AGENT_CENTAUR_CANCEL_COPY,
    );
  });

  it('refuses to substitute a guessed request when intent is unavailable', () => {
    expect(CENTAUR_TURN_COPY['centaur-turn-offered'].missingIntent).toBe(
      AGENT_CENTAUR_UNUSABLE_REQUEST_COPY,
    );
  });

  it('requires a fresh exact preview and approval after either outcome', () => {
    const instruction = AGENT_CENTAUR_CONTINUE_COPY;
    expect(CENTAUR_TURN_COPY['centaur-turn-recorded'].continuation).toBe(
      instruction,
    );
    expect(CENTAUR_TURN_COPY['centaur-turn-no-change'].continuation).toBe(
      instruction,
    );
  });

  it('uses the product ellipsis convention', () => {
    const allCopy = Object.values(CENTAUR_TURN_COPY)
      .flatMap((entry) => Object.values(entry))
      .join('\n');
    expect(allCopy).not.toContain('...');
  });
});
