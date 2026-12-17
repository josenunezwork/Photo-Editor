import type { AppliedEffectStepDirection } from '@/lib/shell/lastAppliedEffect';

export const INSTANT_EFFECT_PILL_COPY = {
  announcement: (label: string): string => `${label}: Less, More and Undo are available.`,
  stepRefused: (label: string, direction: AppliedEffectStepDirection): string =>
    `Could not make ${label} ${direction === 'more' ? 'stronger' : 'weaker'}.`,
};
