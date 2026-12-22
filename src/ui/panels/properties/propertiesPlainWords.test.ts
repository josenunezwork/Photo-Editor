import { describe, expect, it } from 'vitest';
import { EFFECT_COLOR_EDITOR_COPY } from '@/ui/panels/effect-color-review-lazy/effectColorReviewCopy';
import { RAMP_EDITOR_COPY } from '@/ui/panels/gradient-ramp-lazy/gradientRampReviewCopy';
import { BLEND_IF_REVIEW_COPY } from './blendIfReviewCopy';
import { CHANNEL_MIXER_REVIEW_COPY } from './channelMixerReviewCopy';
import { CHANNEL_MIXER_EDITOR_COPY } from './channelMixerEditorCopy';
import { EFFECT_COLOR_REVIEW_COPY } from './effectColorReviewCopy';
import { EFFECT_SETTINGS_REUSE_COPY } from './effectSettingsReuseCopy';
import { EFFECT_WORKSPACE_COPY } from './effectWorkspaceCopy';
import { GRADIENT_RAMP_REVIEW_COPY } from './gradientRampReviewCopy';
import { LOOK_EXCLUSION_COPY, LOOK_WRITE_REASON_COPY, SAVE_LOOK_COPY, lookAppliedText } from './saveLookCopy';
import { SELECTED_TEXT_FORMAT_COPY, selectedTextFormatOutcome } from './selectedTextFormattingCopy';
import { STYLE_PRESET_COPY, STYLE_PRESET_REASON_COPY } from './stylePresetCopy';
import { TEXT_METRIC_ENTRY_COPY } from './textMetricEntryCopy';
import { VECTOR_STYLE_COPY } from './vectorSectionCopy';
import type { TextRunStyleCommitStatus } from '@/state/editorStore';

/** Engineering words a shop owner should never read in the Properties panel. */
const JARGON = /\b(native|retired?|retires|explicitly|dispatched|publication|metadata|normali[sz](e|ed|ation)|readback|identity|candidate|registered|operation|uniquely|finite|no longer current|Inspect|node)\b/i;

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

const COPY = {
  BLEND_IF_REVIEW_COPY, CHANNEL_MIXER_REVIEW_COPY, CHANNEL_MIXER_EDITOR_COPY, EFFECT_COLOR_REVIEW_COPY,
  EFFECT_SETTINGS_REUSE_COPY, EFFECT_WORKSPACE_COPY, GRADIENT_RAMP_REVIEW_COPY, SAVE_LOOK_COPY, LOOK_WRITE_REASON_COPY,
  LOOK_EXCLUSION_COPY, SELECTED_TEXT_FORMAT_COPY, STYLE_PRESET_COPY, STYLE_PRESET_REASON_COPY, TEXT_METRIC_ENTRY_COPY,
  VECTOR_STYLE_COPY,
};

const OUTCOMES: TextRunStyleCommitStatus[] = [
  'committed', 'unchanged', 'publication-unconfirmed', 'run-cap-exceeded', 'grapheme-unavailable', 'invalid-range',
  'non-grapheme-boundary', 'invalid-style', 'invalid-runs', 'resource-unavailable', 'mutation-refused',
];

describe('Properties panel copy', () => {
  it.each(Object.entries(COPY))('%s uses plain words', (_name, copy) => {
    const all = strings(copy);
    expect(all.length).toBeGreaterThan(0);
    expect(all.filter(text => JARGON.test(text))).toEqual([]);
  });

  it('words generated outcomes plainly', () => {
    const generated = [lookAppliedText('Warm', 3), ...OUTCOMES.map(selectedTextFormatOutcome)];
    expect(generated.filter(text => JARGON.test(text))).toEqual([]);
  });

  it('states what changed and one reopen action without naming Properties', () => {
    const messages = [
      EFFECT_COLOR_EDITOR_COPY.unavailable,
      EFFECT_COLOR_REVIEW_COPY.retired,
      CHANNEL_MIXER_REVIEW_COPY.retired,
      BLEND_IF_REVIEW_COPY.retired,
      EFFECT_SETTINGS_REUSE_COPY.retired,
      GRADIENT_RAMP_REVIEW_COPY.retired,
      RAMP_EDITOR_COPY.unavailable,
    ];
    for (const message of messages) {
      expect(message.length).toBeLessThanOrEqual(60);
      expect(message).not.toMatch(/from Properties/i);
      expect(message).not.toMatch(/\b(close|cancel)\b.*\bopen\b/i);
    }
    expect(EFFECT_COLOR_EDITOR_COPY.unavailable).toBe('The effect changed. Reopen to keep editing.');
    expect(EFFECT_COLOR_REVIEW_COPY.retired).toBe('The effect changed. Reopen to keep editing.');
    expect(CHANNEL_MIXER_REVIEW_COPY.retired).toBe('The effect changed. Reopen to keep editing.');
    expect(EFFECT_SETTINGS_REUSE_COPY.retired).toBe('The effect changed. Reopen to keep editing.');
    expect(GRADIENT_RAMP_REVIEW_COPY.retired).toBe('The effect changed. Reopen to keep editing.');
    expect(BLEND_IF_REVIEW_COPY.retired).toBe('The layer changed. Reopen to keep editing.');
    expect(RAMP_EDITOR_COPY.unavailable).toBe('This ramp was applied or the effect changed. Reopen to edit.');
  });
});
