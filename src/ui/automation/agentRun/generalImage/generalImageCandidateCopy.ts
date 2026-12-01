import { generalImageMoney } from './generalImageMoney';
export const GENERAL_IMAGE_CANDIDATE_COPY = {
  showAlternative: 'Show Alternative',
  preparingAlternative: 'Preparing alternative…',
  optionsLabel: 'Number of image engine options',
  unknownCost: 'Costs about three times as much; allow about three times the time.',
  cost: (micros: number) => `${generalImageMoney(micros * 3)} reserved for three images; the provider’s final charge could be higher. Allow about three times the time.`,
  drafts: 'Draft options',
  localOption: (number: number, option?: string) => {
    const labels: Readonly<Record<string, string>> = {
      'baseline': 'Original draft',
      'no-hf-detail': 'Less fine detail',
      'rim-sharp': 'Crisp edge',
      'no-unmix': 'Soft edge',
      'no-unmix-sharp': 'Sharper edge',
      'donor': 'Match pattern',
      'lama': 'Rebuild area',
      'remove-mark': 'Remove mark',
      'match-ring': 'Blend surroundings',
      'shadow-only': 'Shadow only',
      'gentle-ground': 'Light match',
      'soft-contact': 'Soft shadow',
      'cutout-crisp': 'Crisp cutout',
      'cutout-soft': 'Soft cutout',
    };
    const label = option ? labels[option] : 'Suggested draft';
    return label ? `Draft ${String(number)} · ${label}` : `Draft ${String(number)}`;
  },
  filmstrip: 'Image options',
  option: (number: number) => `Option ${String(number)}`,
  keys: 'Hover to compare. Use ← / → or 1–3 to choose.',
  tryMore: 'Try 3 more',
  ready: (ready: number, requested: number, sent?: number) => {
    const words = (count: number) => ['Zero', 'One', 'Two', 'Three'][count] ?? String(count);
    const missing = requested - ready;
    const sentSuffix = sent !== undefined && sent < requested ? ` (${String(sent)} of ${String(requested)} sent)` : '';
    return missing === 0 ? `${words(ready)} options ready` : `${words(ready)} of ${words(requested).toLowerCase()} ready — ${words(missing).toLowerCase()} could not be made${sentSuffix}`;
  },
  retryOption: (option: number) => `Retry Option ${String(option)}`,
  retryCost: (micros: number) => `Retry reserves ${generalImageMoney(micros)} for this option; the provider’s final charge could be higher.`,
  retryCostUnknown: 'The retry price is unavailable. Reconnect the image engine to check its price.',
  retryOverLimit: 'This retry exceeds the remaining image spending limit.',
  failedOption: (option: number, kind: string, dispatch: string) => {
    const reason = kind === 'rate' ? 'the image service was busy' : kind === 'billing' ? 'the spending allowance was insufficient' : kind === 'auth' ? 'the image service needs sign-in' : kind === 'model-unavailable' ? 'the image model was unavailable' : kind === 'content' ? 'the image service declined the request' : kind === 'input' ? 'the image service could not accept the request' : kind === 'invalid' ? 'the returned image could not be used' : 'the image service did not return a usable result';
    return `Option ${String(option)} could not be made: ${reason}. ${dispatch === 'notSent' ? 'Nothing was sent; its image reservation was released.' : 'Its image reservation remains counted; retrying adds another image request.'}`;
  },
  choose: 'Choose the option you like, then Keep.',
  insufficient: 'Three options exceed the remaining image spending limit. Choose one option or change the limit.',
  unavailable: 'Three options are unavailable with this engine or request. Choose one option to continue.',
  moreDirection: 'Make three more alternatives for the same request. Keep the original source and task permissions.',
} as const;
