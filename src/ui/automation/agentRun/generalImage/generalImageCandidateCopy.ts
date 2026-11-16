import { generalImageMoney } from './generalImageMoney';
export const GENERAL_IMAGE_CANDIDATE_COPY = {
  options: 'Options:',
  optionsLabel: 'Number of image engine options',
  unknownCost: 'Costs about three times as much; allow about three times the time.',
  cost: (micros: number) => `Up to ${generalImageMoney(micros * 3)} for three images; allow about three times the time.`,
  filmstrip: 'Image options',
  option: (number: number) => `Option ${String(number)}`,
  keys: 'Hover to compare. Use ← / → or 1–3 to choose.',
  tryMore: 'Try 3 more',
  ready: (ready: number, requested: number) => {
    const words = (count: number) => ['Zero', 'One', 'Two', 'Three'][count] ?? String(count);
    const missing = requested - ready;
    return missing === 0 ? `${words(ready)} options ready` : `${words(ready)} of ${words(requested).toLowerCase()} ready — ${words(missing).toLowerCase()} could not be made`;
  },
  retry: 'Retry Three Options',
  choose: 'Choose the option you like, then Keep.',
  insufficient: 'Three options exceed the remaining image spending limit. Choose one option or change the limit.',
  unavailable: 'Three options are unavailable with this worker or request. Choose one option to continue.',
  moreDirection: 'Make three more alternatives for the same request. Keep the original source and task permissions.',
} as const;
