import { defaultLevelsChannel, LEVELS_CHANNELS } from '@/engine/ops/registry';
import type { LevelsChannel, LevelsChannelState, LevelsMap } from '@/model/AdjustmentNode';
import { boundedLevelsChannel, LEVELS_NUMBER_FIELDS } from '@/ui/panels/properties/levelsReviewOwner';

export type LevelsNumberField = typeof LEVELS_NUMBER_FIELDS[number];
export type LevelsChannelDraft = Record<LevelsNumberField, string> & Pick<LevelsChannelState, 'clampInput' | 'clampOutput'>;
export type LevelsDraft = Record<LevelsChannel, LevelsChannelDraft>;

export function levelsChannelDraft(value: LevelsChannelState): LevelsChannelDraft {
  return { lowInput: String(value.lowInput), highInput: String(value.highInput), gamma: String(value.gamma),
    lowOutput: String(value.lowOutput), highOutput: String(value.highOutput), clampInput: value.clampInput, clampOutput: value.clampOutput };
}

export function levelsDraft(value: LevelsMap): LevelsDraft {
  return { value: levelsChannelDraft(value.value), red: levelsChannelDraft(value.red), green: levelsChannelDraft(value.green),
    blue: levelsChannelDraft(value.blue), alpha: levelsChannelDraft(value.alpha) };
}

/** Composition can exceed the input limit; its native text remains intact while the model refuses Apply. */
export function boundedLevelsText(value: string): string {
  return value.length <= 32 ? value : '?';
}

export function levelsNumber(text: string, field: LevelsNumberField): number | null {
  if (text.length > 32 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= (field === 'gamma' ? 0.1 : 0) && value <= (field === 'gamma' ? 10 : 1) ? value : null;
}

export function reviewedLevelsChannel(draft: LevelsChannelDraft): LevelsChannelState | null {
  const candidate = { lowInput: levelsNumber(draft.lowInput, 'lowInput'), highInput: levelsNumber(draft.highInput, 'highInput'),
    gamma: levelsNumber(draft.gamma, 'gamma'), lowOutput: levelsNumber(draft.lowOutput, 'lowOutput'),
    highOutput: levelsNumber(draft.highOutput, 'highOutput'), clampInput: draft.clampInput, clampOutput: draft.clampOutput };
  return boundedLevelsChannel(candidate) ? candidate : null;
}

export function reviewedLevels(draft: LevelsDraft): LevelsMap | null {
  const value = reviewedLevelsChannel(draft.value);
  const red = reviewedLevelsChannel(draft.red);
  const green = reviewedLevelsChannel(draft.green);
  const blue = reviewedLevelsChannel(draft.blue);
  const alpha = reviewedLevelsChannel(draft.alpha);
  return value && red && green && blue && alpha ? { value, red, green, blue, alpha } : null;
}

export function resetLevelsChannel(draft: LevelsDraft, channel: LevelsChannel): LevelsDraft {
  return { ...draft, [channel]: levelsChannelDraft(defaultLevelsChannel()) };
}

export function levelsFieldName(channel: LevelsChannel, field: keyof LevelsChannelState): string {
  return channel + '-' + field;
}

/** Read the mounted native fields together so Apply includes even a just-completed composition. */
export function readLevelsDraft(form: HTMLFormElement): LevelsDraft | null {
  const draft = {} as LevelsDraft;
  for (const channel of LEVELS_CHANNELS) {
    const fields = {} as LevelsChannelDraft;
    for (const field of LEVELS_NUMBER_FIELDS) {
      const input = form.elements.namedItem(levelsFieldName(channel, field));
      if (!(input instanceof HTMLInputElement)) return null;
      fields[field] = boundedLevelsText(input.value);
    }
    for (const field of ['clampInput', 'clampOutput'] as const) {
      const input = form.elements.namedItem(levelsFieldName(channel, field));
      if (!(input instanceof HTMLInputElement)) return null;
      fields[field] = input.checked;
    }
    draft[channel] = fields;
  }
  return draft;
}
