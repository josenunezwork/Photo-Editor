/** What happens in a job in steps, in words for the person and in the events every work of Ask is shown by (askLiveEvents.ts). */
import type { ChainEnd } from '@/lib/automation/askChain/conductor';
import { flat, scaled } from '@/lib/automation/askChain/picture';
import type { Box, ChainEvent, Size, Step } from '@/lib/automation/askChain/types';
import type { AskLiveBox, AskLiveEvent } from '@/lib/automation/askLive/askLiveEvents';

import { CHAIN_COPY, endWords, stepWords, wrongWords } from './chainCopy';

const { live: COPY } = CHAIN_COPY, THUMB = 96;
const boxOf = ({ bottom, left, right, top }: Box): AskLiveBox => ({ left: Math.round(left), top: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) });
function wordsOf(step: Step): string {
  switch (step.do) {
    case 'cutout': return COPY.cuts(step.thing);
    case 'mask': return COPY.outlines(step.thing);
    case 'fill': return COPY.fills;
    case 'paint': return COPY.paints;
    case 'draw': return COPY.draws;
    case 'program': return COPY.puts;
  }
}

/** `photo`: only a place in a picture of its size is a place on the open photo. */
export function liveOf(event: ChainEvent, photo: Size): AskLiveEvent[] {
  switch (event.kind) {
    case 'thinks': return [{ kind: 'saying', words: CHAIN_COPY.thinking }];
    case 'step': {
      const { at, frame, step } = event, words: AskLiveEvent = { kind: 'saying', words: wordsOf(step) };
      return at && frame?.width === photo.width && frame.height === photo.height ? [words, { kind: 'touching', places: [{ box: boxOf(at), name: 'thing' in step ? step.thing : COPY.place }] }] : [words];
    }
    case 'looks': return [{ kind: 'checking', words: COPY.looks[event.for] }];
    case 'made': {
      const { state } = event, name = stepWords(state), picture = state.shows === null ? undefined : state.pictures.get(state.shows);
      // Small, and made only when it is about to be shown.
      return name === null ? [] : [{ kind: 'made', name, state: state.number, ...(picture ? { picture: () => { const { data, height, width } = scaled(flat(picture), THUMB); return createImageBitmap(new ImageData(data, width, height)); } } : {}) }];
    }
    case 'failed': return [{ kind: 'went back', why: COPY.failed }];
    case 'not right': return [{ kind: 'went back', why: COPY.wrong(wrongWords(event)[0]!) }];
  }
}

export function liveEnd(end: ChainEnd): AskLiveEvent {
  if (end.did === 'ask') return { kind: 'asks', question: end.say };
  return { kind: 'done', how: end.did === 'done' ? 'finished' : end.did === 'stopped' ? 'stopped' : 'gave up', words: endWords(end) };
}
