import { describe, expect, it } from 'vitest';
import { existingTextUpdateStopOutcome, EXISTING_TEXT_UPDATE_COPY } from './existingTextUpdateOutcome';
import { statusMessage } from './copy';

describe('existing text stop presentation', () => {
  it('treats a verified no-op as already satisfied and leaves other operations alone', () => {
    const outcome = { kind: 'failed' as const, code: 'no-op' as const, revision: 4 };
    expect(existingTextUpdateStopOutcome('gimpshop.update_text_content', outcome)).toEqual({ code: 'existing-text-already-satisfied', satisfied: true });
    expect(existingTextUpdateStopOutcome('gimpshop.transform_layer', outcome)).toBeNull();
  });

  it('gives each checked text refusal specific copy without treating uncertainty as clean failure', () => {
    const outcome = existingTextUpdateStopOutcome('gimpshop.update_text_content', { kind: 'failed', code: 'text-formatting-ambiguous', revision: 4 });
    expect(outcome).toEqual({ code: 'existing-text-formatting-refused', satisfied: false });
    expect(outcome && EXISTING_TEXT_UPDATE_COPY[outcome.code]).toBe(EXISTING_TEXT_UPDATE_COPY['existing-text-formatting-refused']);
    expect(statusMessage('existing-text-formatting-refused')).toBe(EXISTING_TEXT_UPDATE_COPY['existing-text-formatting-refused']);
    expect(existingTextUpdateStopOutcome('gimpshop.update_text_content', { kind: 'uncertain', code: 'commit-state-uncertain', revisionBefore: 4, revisionAfter: 4 })).toBeNull();
  });
});
