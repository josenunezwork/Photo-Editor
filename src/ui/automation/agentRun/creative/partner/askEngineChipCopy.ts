import type { AskEngineChipKind } from './askEngineChipKind';

export const ASK_ENGINE_CHIP_COPY = Object.freeze({
  label: Object.freeze({
    device: 'On this device',
    attention: 'On this device',
    ready: 'Using a model',
    working: 'Using a model',
    linking: 'Connecting',
    unchecked: 'Not checked yet',
  } satisfies Record<AskEngineChipKind, string>),
  imagesOn: 'Images on',
  imagesOff: 'Images off',
  /** The tip while nothing is known: the engine state's own label ("Checking…") would claim a check that is not running. */
  uncheckedTip: 'Engine not checked yet. Click to check it.',
});

/** The tip is the engine state's own label, then whether paid images are on once an engine is connected. */
export function askEngineChipTip(stateLabel: string, images: 'on' | 'off' | null): string {
  if (images === null) return stateLabel;
  return `${stateLabel} · ${images === 'on' ? ASK_ENGINE_CHIP_COPY.imagesOn : ASK_ENGINE_CHIP_COPY.imagesOff}`;
}

/** The button's name starts with its visible words, so a spoken "On this device" still finds it. */
export function askEngineChipName(kind: AskEngineChipKind, tip: string): string {
  return `${ASK_ENGINE_CHIP_COPY.label[kind]}, ${tip}`;
}
