import { authoredChannelMixerWeight, CHANNEL_MIXER_WEIGHTS, type ChannelMixerRecipe, type ChannelMixerWeight } from '@/ui/panels/properties/channelMixerReviewOwner';

export type ChannelMixerDraft = Record<ChannelMixerWeight, string> & { monochrome: boolean };
export const CHANNEL_MIXER_ROWS = [
  { name: 'red', fields: ['rr', 'rg', 'rb'] },
  { name: 'green', fields: ['gr', 'gg', 'gb'] },
  { name: 'blue', fields: ['br', 'bg', 'bb'] },
] as const;
export type ChannelMixerOutput = typeof CHANNEL_MIXER_ROWS[number]['name'];

export function channelMixerDraft(recipe: ChannelMixerRecipe): ChannelMixerDraft {
  const draft = { monochrome: recipe.monochrome } as ChannelMixerDraft;
  for (const field of CHANNEL_MIXER_WEIGHTS) draft[field] = Object.is(recipe[field], -0) ? '-0' : String(recipe[field]);
  return draft;
}

/** Composition may exceed maxlength; preserve native text and refuse it rather than retaining an oversized model string. */
export function boundedChannelMixerText(text: string): string {
  return text.length <= 64 ? text : '?';
}

export function channelMixerNumber(text: string, field: ChannelMixerWeight, original: number): number | null {
  if (text.length > 64 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null;
  const value = Number(text);
  return authoredChannelMixerWeight(field, value, original) ? value : null;
}

export function reviewedChannelMixer(draft: ChannelMixerDraft, original: ChannelMixerRecipe): ChannelMixerRecipe | null {
  const recipe = { monochrome: draft.monochrome } as ChannelMixerRecipe;
  for (const field of CHANNEL_MIXER_WEIGHTS) {
    const value = channelMixerNumber(draft[field], field, original[field]);
    if (value === null) return null;
    recipe[field] = value;
  }
  return recipe;
}

export function readChannelMixerDraft(form: HTMLFormElement): ChannelMixerDraft | null {
  const draft = {} as ChannelMixerDraft;
  for (const field of CHANNEL_MIXER_WEIGHTS) {
    const input = form.elements.namedItem(field);
    if (!(input instanceof HTMLInputElement)) return null;
    draft[field] = boundedChannelMixerText(input.value);
  }
  const monochrome = form.elements.namedItem('monochrome');
  if (!(monochrome instanceof HTMLInputElement)) return null;
  draft.monochrome = monochrome.checked;
  return draft;
}

export function resetChannelMixerRow(draft: ChannelMixerDraft, output: ChannelMixerOutput): ChannelMixerDraft {
  const next = { ...draft };
  const row = CHANNEL_MIXER_ROWS.find((entry) => entry.name === output);
  if (row) for (const field of row.fields) next[field] = field[0] === field[1] ? '1' : '0';
  return next;
}
